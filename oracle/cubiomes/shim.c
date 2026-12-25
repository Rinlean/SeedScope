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

void oracle_apply_seed_dim(void *handle, int dim, long long seed) {
    applySeed((Generator *)handle, dim, (unsigned long long)seed);
}

void oracle_apply_seed(void *handle, long long seed) {
    oracle_apply_seed_dim(handle, DIM_OVERWORLD, seed);
}

// Returns 1 if the position is a viable Swamp Hut biome, 0 otherwise.
int oracle_is_swamp_hut_viable(void *handle, int x, int z) {
    return isViableStructurePos(Swamp_Hut, (Generator *)handle, x, z, 0);
}

static int java_profile(int patch);

static int structure_type(int kind) {
    static const int types[] = {Village, Igloo, Outpost, Monument, Mansion,
        Ancient_City, Trial_Chambers, Fortress, Bastion, Ruined_Portal_N};
    return (unsigned)kind < sizeof(types)/sizeof(types[0]) ? types[kind] : -1;
}

int oracle_structure_pos(int patch, int kind, long long seed, int rx, int rz, int *x, int *z) {
    int mc = java_profile(patch), type = structure_type(kind);
    Pos pos;
    if (!mc || type < 0 || !getStructurePos(type, mc, seed, rx, rz, &pos)) return 0;
    *x = pos.x;
    *z = pos.z;
    return 1;
}

int oracle_is_structure_viable(void *handle, int kind, int x, int z) {
    int type = structure_type(kind);
    return type >= 0 && isViableStructurePos(type, (Generator *)handle, x, z, 0);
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
        case 1:   return MC_1_21_1;
        case 4:   return MC_1_21_WD;
        case 5:   return MC_1_21_5;
        case 262: return MC_26_2;
        case 263: return MC_26_3;
        case 264: return MC_26_4;
        default:  return 0;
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
    return mc && id >= ocean && id <= ice_caves &&
        isOverworld(mc, id) && biome2str(mc, id) != NULL;
}

int oracle_java_overworld_biome(const char *name, int patch) {
    int mc = java_profile(patch);
    if (!mc) return none;
    for (int id = ocean; id <= ice_caves; ++id) {
        if (!isOverworld(mc, id)) continue;
        const char *canonical = biome2str(mc, id);
        if (canonical && strcmp(canonical, name) == 0) return id;
    }
    return none;
}

void oracle_free(void *handle) {
    free(handle);
}

int oracle_valid_nether_biome_id(int id, int patch) {
    return java_profile(patch) && (id == nether_wastes ||
        (id >= soul_sand_valley && id <= basalt_deltas));
}

int oracle_java_nether_biome(const char *name, int patch) {
    int mc = java_profile(patch);
    for (int id = nether_wastes; id <= basalt_deltas; ++id) {
        if (oracle_valid_nether_biome_id(id, patch) && !strcmp(biome2str(mc, id), name))
            return id;
    }
    return none;
}

int oracle_approx_surface_heights(const void *handle, float *out_y, int qx, int qz, int width, int height) {
    const Generator *g = (const Generator *)handle;
    if (!g || !out_y || width <= 0 || height <= 0 || g->dim != DIM_OVERWORLD) return 1;
    return mapApproxHeight(out_y, NULL, g, NULL, qx, qz, width, height);
}
