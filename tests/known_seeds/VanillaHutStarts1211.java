import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

class VanillaHutStarts1211 {
    public static void main(String[] args) throws Exception {
        boolean area = args.length > 0 && args[0].equals("--area");
        boolean sampleCenters = args.length > 0 && args[0].equals("--center-biomes");
        boolean climateSpawn = args.length > 0 && args[0].equals("--spawn-climate");
        boolean villages = args.length > 0 && args[0].equals("--villages");
        String structureSetName = null;
        String[] fixtureArgs;
        if (args.length > 1 && args[0].equals("--structure-set")) {
            structureSetName = args[1];
            fixtureArgs = Arrays.copyOfRange(args, 2, args.length);
        } else if (area || sampleCenters || climateSpawn || villages) {
            if (villages) structureSetName = "villages";
            fixtureArgs = Arrays.copyOfRange(args, 1, args.length);
        } else {
            fixtureArgs = args;
        }
        if (area ? fixtureArgs.length != 3 : climateSpawn ? fixtureArgs.length != 1 : fixtureArgs.length < 3 || fixtureArgs.length % 2 == 0) {
            throw new IllegalArgumentException("Usage: VanillaHutStarts1211 SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts1211 --villages SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts1211 --structure-set SET_NAME SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts1211 --area SEED BLOCK_X BLOCK_Z or --center-biomes SEED BLOCK_X BLOCK_Z ..."
                + " or VanillaHutStarts1211 --spawn-climate SEED");
        }
        final String selectedSet = structureSetName;
        long seed = Long.parseLong(fixtureArgs[0]);
        // Mojang's 1.21.1 mappings name these SharedConstants and Bootstrap.
        ab.a();
        akt.a();
        // WorldLoader loads the built-in vanilla pack and normal world preset.
        var packConfig = new alo.d(ats.c(), ddr.c, true, true);
        var config = new alo.c(packConfig, Enum.valueOf(eu.a.class, "DEDICATED"), 2);
        alo.<dzt, Void>a(config,
            context -> {
                var dimensions = ejh.a(context.c());
                return new alo.b<>(dimensions, dimensions.a(context.d().d(lu.bb)).b());
            },
            (resources, reloadables, registries, dimensions) -> {
                try (resources) {
                    inspect(seed, fixtureArgs, resources, registries.a(), dimensions,
                        area, sampleCenters, climateSpawn, villages, selectedSet);
                    return null;
                } catch (Exception error) {
                    throw new RuntimeException(error);
                }
            }, Runnable::run, Runnable::run).join();
    }

    static void inspect(long seed, String[] args, atu resources, ka registry, dzt dimensions,
            boolean area, boolean sampleCenters, boolean climateSpawn, boolean villages, String structureSetName) throws Exception {
        var stem = dimensions.a(dwz.b).orElseThrow();
        var generator = dimensions.a();
        var height = dcy.e(stem.a().a().n(), stem.a().a().o());
        var noise = dzm.a(registry.b(), dzd.c, seed);
        if (climateSpawn) {
            // Climate.Sampler.findSpawnPosition returns the pre-terrain estimate.
            var point = noise.b().a();
            System.out.printf("seed=%d climate=(%d,%d) chunkCenter=(%d,%d)%n",
                seed, point.u(), point.w(),
                Math.floorDiv(point.u(), 16) * 16 + 8, Math.floorDiv(point.w(), 16) * 16 + 8);
            return;
        }
        if (area) {
            int cx = Integer.parseInt(args[1]), cz = Integer.parseInt(args[2]);
            // Generate vanilla ProtoChunk biome palettes, including neighbors
            // selected by BiomeManager across the edge of the sample.
            var chunks = new java.util.HashMap<dcd, dvs>();
            var manager = new ddy((x, y, z) -> {
                var key = new dcd(x >> 2, z >> 2); // quart coordinates to chunks
                return chunks.computeIfAbsent(key, pos -> {
                    var chunk = new dvs(pos, dvv.a, height, registry.d(lu.aF), null);
                    chunk.a(generator.d(), noise.b()); // fillBiomesFromNoise
                    chunk.a(dvz.f); // setPersistedStatus(BIOMES)
                    return chunk;
                }).getNoiseBiome(x, y, z);
            }, ddy.a(seed));
            try (var out = Files.newBufferedWriter(Path.of(seed + ".txt"))) {
                for (int z = -128; z <= 128; z++) {
                    for (int x = -128; x <= 128; x++) {
                        var biome = manager.a(new jd(cx + x, 64, cz + z));
                        out.write(biome.e().orElseThrow().a() + "\n");
                    }
                }
            }
            return;
        }
        if (sampleCenters) {
            inspectCenterBiomes(seed, args, generator, noise);
            return;
        }
        var state = generator.a(registry.b(lu.aT), noise, seed);
        var options = new dzw(seed, true, false);
        // Generating starts only uses the manager to read and write the supplied chunk.
        var structureManager = new ddq(null, options, null);
        var structureSet = registry.d(lu.aT).a(akr.b(structureSetName != null ? structureSetName : "swamp_huts"));
        var placement = (ekm) structureSet.b();
        System.out.printf("seed=%d height=[%d,%d) structures=%b spacing=%d separation=%d salt=%d spread=%s%n",
            seed, height.I_(), height.I_() + height.J_(), structureManager.a(),
            placement.a(), placement.b(), placement.i(), placement.c().c());

        var storage = erf.b(Files.createTempDirectory(Path.of("."), "fixture-world-"));
        try (var level = storage.d("overworld")) {
            var templates = new enu(resources, level, azx.a(), registry.b(lu.f));
            var context = new ekh(resources, registry, templates);
            var biomeSource = generator.d();
            for (int i = 1; i < args.length; i += 2) {
                int regionX = Integer.parseInt(args[i]);
                int regionZ = Integer.parseInt(args[i + 1]);
                // getPotentialStructureChunk takes chunk coordinates in the selected region.
                var pos = placement.a(seed,
                    Math.multiplyExact(regionX, placement.a()),
                    Math.multiplyExact(regionZ, placement.a()));
                var chunk = new dvs(pos, dvv.a, height, registry.d(lu.aF), null);
                // ChunkGenerator.createStructures is the vanilla structure-start stage.
                if (structureManager.a()) {
                    generator.a(registry, state, structureManager, chunk, templates);
                }
                if (structureSetName != null) {
                    String foundId = "absent";
                    String foundPoint = "none";
                    String foundBiome = "unknown";
                    for (var entry : structureSet.a()) {
                        var structure = entry.a().a();
                        var start = chunk.a(structure);
                        if (start != null && start.b()) {
                            foundId = entry.a().e().orElseThrow().a().toString();
                            var sCtx = new ejr.a(registry, generator, biomeSource, noise, templates,
                                seed, pos, height, structure.a()::a);
                            var genStub = structure.a(sCtx);
                            if (genStub.isPresent()) {
                                var pt = genStub.get().b();
                                foundPoint = pt.toString();
                                foundBiome = biomeSource.getNoiseBiome(jx.a(pt.u()), jx.a(pt.v()),
                                    jx.a(pt.w()), noise.b()).e().orElseThrow().a().toString();
                            }
                            break;
                        }
                    }
                    if (foundId.equals("absent")) {
                        var sampleStructure = structureSet.a().getFirst().a().a();
                        var sCtx = new ejr.a(registry, generator, biomeSource, noise, templates,
                            seed, pos, height, sampleStructure.a()::a);
                        var genStub = sampleStructure.a(sCtx);
                        if (genStub.isPresent()) {
                            var pt = genStub.get().b();
                            foundPoint = pt.toString();
                            foundBiome = biomeSource.getNoiseBiome(jx.a(pt.u()), jx.a(pt.v()),
                                jx.a(pt.w()), noise.b()).e().orElseThrow().a().toString();
                        }
                    }
                    String field = villages ? "village" : "start";
                    System.out.printf("region=(%d,%d) chunk=%s biome=%s sample=%s %s=%s%n",
                        regionX, regionZ, pos, foundBiome, foundPoint, field, foundId);
                } else {
                    var hut = structureSet.a().getFirst().a().a();
                    var hutContext = new ejr.a(registry, generator, biomeSource, noise, templates,
                        seed, pos, height, hut.a()::a);
                    var point = hut.a(hutContext).orElseThrow().b();
                    var biome = biomeSource.getNoiseBiome(jx.a(point.u()), jx.a(point.v()),
                        jx.a(point.w()), noise.b());
                    var start = chunk.a(hut);
                    System.out.printf("region=(%d,%d) chunk=%s biome=%s sample=%s swamp_hut=%s%n",
                        regionX, regionZ, pos, biome.e().orElseThrow().a(), point,
                        start != null && start.b() ? start.a(context, pos) : "absent");
                }
            }
        }
    }

    static void inspectCenterBiomes(long seed, String[] args, duz generator, dzm noise) {
        // BiomeManager.getBiome applies vanilla's seeded block-to-noise-biome lookup.
        var source = generator.d();
        var biomeManager = new ddy((x, y, z) -> source.getNoiseBiome(x, y, z, noise.b()), ddy.a(seed));
        for (int i = 1; i < args.length; i += 2) {
            var point = new jd(Integer.parseInt(args[i]), 64, Integer.parseInt(args[i + 1]));
            var biome = biomeManager.a(point).e().orElseThrow().a();
            System.out.printf("seed=%d sample=%s biome=%s%n", seed, point, biome);
        }
    }

}
