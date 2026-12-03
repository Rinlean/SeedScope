// Compare Cubiomes' exact block-scale bulk generation to individual samples.
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "generator.h"
#include "biomes.h"

static void check_circle(Generator *g, int seed, int cx, int cz, int biome)
{
    const int radius = 128;
    const int width = 2 * radius + 1;
    const Range area = {1, cx - radius, cz - radius, width, width, 64, 1};
    applySeed(g, DIM_OVERWORLD, seed);
    int *cache = allocCache(g, area);
    assert(cache);

    clock_t start = clock();
    int status = genBiomes(g, cache, area);
    double bulk_ms = 1000.0 * (clock() - start) / CLOCKS_PER_SEC;
    assert(status == 0);

    start = clock();
    int nearest_dist_sq = radius * radius + 1;
    int nearest_x = 0, nearest_z = 0, count = 0;
    for (int z = 0; z < width; z++) {
        for (int x = 0; x < width; x++) {
            int dx = x - radius;
            int dz = z - radius;
            int dist_sq = dx * dx + dz * dz;
            if (dist_sq > radius * radius)
                continue;
            int point = getBiomeAt(g, 1, cx + dx, 64, cz + dz);
            assert(point == cache[z * width + x]);
            if (point == biome && dist_sq < nearest_dist_sq) {
                nearest_dist_sq = dist_sq;
                nearest_x = cx + dx;
                nearest_z = cz + dz;
            }
            count++;
        }
    }
    double single_ms = 1000.0 * (clock() - start) / CLOCKS_PER_SEC;
    assert(count == 51433);

    printf("Seed %d matched all %d samples: %.1f ms bulk, %.1f ms individually. ",
        seed, count, bulk_ms, single_ms);
    if (seed == 257) {
        assert(nearest_dist_sq == 7057 && nearest_x == 3999 && nearest_z == 3836);
        assert(cache[radius * width + radius] == swamp);
        printf("Plains at (%d,%d), squared distance %d.\n",
            nearest_x, nearest_z, nearest_dist_sq);
    } else {
        assert(nearest_dist_sq > radius * radius);
        assert(cache[radius * width + radius] == ocean);
        puts("No swamp in the circle.");
    }
    free(cache);
}

int main(void)
{
    const int profiles[] = {MC_1_21_1, MC_1_21_WD};
    const char *names[] = {"1.21.1", "1.21.4"};
    for (int i = 0; i < 2; i++) {
        Generator g;
        setupGenerator(&g, profiles[i], 0);
        printf("Java %s\n", names[i]);
        check_circle(&g, 257, 4000, 3920, plains);
        check_circle(&g, 24469, 0, 0, swamp);
    }
    return 0;
}
