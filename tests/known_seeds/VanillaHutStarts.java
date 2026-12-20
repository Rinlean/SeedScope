import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

class VanillaHutStarts {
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
            throw new IllegalArgumentException("Usage: VanillaHutStarts SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts --villages SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts --structure-set SET_NAME SEED REGION_X REGION_Z ..."
                + " or VanillaHutStarts --area SEED BLOCK_X BLOCK_Z or --center-biomes SEED BLOCK_X BLOCK_Z ..."
                + " or VanillaHutStarts --spawn-climate SEED");
        }
        final String selectedSet = structureSetName;
        long seed = Long.parseLong(fixtureArgs[0]);
        // Mojang's 1.21.4 mappings name these SharedConstants and Bootstrap.
        ab.a();
        akx.a();
        // WorldLoader loads the built-in vanilla pack and normal world preset.
        var packConfig = new alt.d(aud.c(), dhg.c, true, true);
        var config = new alt.c(packConfig, Enum.valueOf(ey.a.class, "DEDICATED"), 2);
        alt.<edo, Void>a(config,
            context -> {
                var dimensions = end.a(context.c());
                return new alt.b<>(dimensions, dimensions.a(context.d().e(mc.bf)).b());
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

    static void inspect(long seed, String[] args, auf resources, kf registry, edo dimensions,
            boolean area, boolean sampleCenters, boolean climateSpawn, boolean villages, String structureSetName) throws Exception {
        var stem = dimensions.a(eau.b).orElseThrow();
        var generator = dimensions.a();
        var height = dgl.e(stem.a().a().n(), stem.a().a().o());
        var noise = edh.a(registry, ecy.c, seed);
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
            var chunks = new java.util.HashMap<dfp, dzn>();
            var manager = new dhn((x, y, z) -> {
                var key = new dfp(x >> 2, z >> 2); // quart coordinates to chunks
                return chunks.computeIfAbsent(key, pos -> {
                    var chunk = new dzn(pos, dzq.a, height, registry.e(mc.aI), null);
                    chunk.a(generator.d(), noise.b()); // fillBiomesFromNoise
                    chunk.a(dzu.f); // setPersistedStatus(BIOMES)
                    return chunk;
                }).getNoiseBiome(x, y, z);
            }, dhn.a(seed));
            try (var out = Files.newBufferedWriter(Path.of(seed + ".txt"))) {
                for (int z = -128; z <= 128; z++) {
                    for (int x = -128; x <= 128; x++) {
                        var biome = manager.a(new ji(cx + x, 64, cz + z));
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
        var state = generator.a(registry.e(mc.aW), noise, seed);
        var options = new edr(seed, true, false);
        // Generating starts only uses the manager to read and write the supplied chunk.
        var structureManager = new dhf(null, options, null);
        var structureSet = registry.e(mc.aW).a(akv.b(structureSetName != null ? structureSetName : "swamp_huts"));
        var placement = (eoi) structureSet.b();
        System.out.printf("seed=%d height=[%d,%d) structures=%b spacing=%d separation=%d salt=%d spread=%s%n",
            seed, height.L_(), height.L_() + height.M_(), structureManager.a(),
            placement.a(), placement.b(), placement.i(), placement.c().c());

        var storage = evg.b(Files.createTempDirectory(Path.of("."), "fixture-world-"));
        try (var level = storage.d("overworld")) {
            var templates = new erq(resources, level, bao.a(), registry.e(mc.f));
            var context = new eod(resources, registry, templates);
            var biomeSource = generator.d();
            for (int i = 1; i < args.length; i += 2) {
                int regionX = Integer.parseInt(args[i]);
                int regionZ = Integer.parseInt(args[i + 1]);
                // getPotentialStructureChunk takes chunk coordinates in the selected region.
                var pos = placement.a(seed,
                    Math.multiplyExact(regionX, placement.a()),
                    Math.multiplyExact(regionZ, placement.a()));
                var chunk = new dzn(pos, dzq.a, height, registry.e(mc.aI), null);
                // ChunkGenerator.createStructures is the vanilla structure-start stage.
                if (structureManager.a()) {
                    generator.a(registry, state, structureManager, chunk, templates, dgj.i);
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
                            var sCtx = new enn.a(registry, generator, biomeSource, noise, templates,
                                seed, pos, height, structure.a()::a);
                            var genStub = structure.a(sCtx);
                            if (genStub.isPresent()) {
                                var pt = genStub.get().b();
                                foundPoint = pt.toString();
                                foundBiome = biomeSource.getNoiseBiome(kc.a(pt.u()), kc.a(pt.v()),
                                    kc.a(pt.w()), noise.b()).e().orElseThrow().a().toString();
                            }
                            break;
                        }
                    }
                    if (foundId.equals("absent")) {
                        var sampleStructure = structureSet.a().getFirst().a().a();
                        var sCtx = new enn.a(registry, generator, biomeSource, noise, templates,
                            seed, pos, height, sampleStructure.a()::a);
                        var genStub = sampleStructure.a(sCtx);
                        if (genStub.isPresent()) {
                            var pt = genStub.get().b();
                            foundPoint = pt.toString();
                            foundBiome = biomeSource.getNoiseBiome(kc.a(pt.u()), kc.a(pt.v()),
                                kc.a(pt.w()), noise.b()).e().orElseThrow().a().toString();
                        }
                    }
                    String field = villages ? "village" : "start";
                    System.out.printf("region=(%d,%d) chunk=%s biome=%s sample=%s %s=%s%n",
                        regionX, regionZ, pos, foundBiome, foundPoint, field, foundId);
                } else {
                    var hut = structureSet.a().getFirst().a().a();
                    var hutContext = new enn.a(registry, generator, biomeSource, noise, templates,
                        seed, pos, height, hut.a()::a);
                    var point = hut.a(hutContext).orElseThrow().b();
                    var biome = biomeSource.getNoiseBiome(kc.a(point.u()), kc.a(point.v()),
                        kc.a(point.w()), noise.b());
                    var start = chunk.a(hut);
                    System.out.printf("region=(%d,%d) chunk=%s biome=%s sample=%s swamp_hut=%s%n",
                        regionX, regionZ, pos, biome.e().orElseThrow().a(), point,
                        start != null && start.b() ? start.a(context, pos) : "absent");
                }
            }
        }
    }

    static void inspectCenterBiomes(long seed, String[] args, dyu generator, edh noise) {
        // BiomeManager.getBiome applies vanilla's seeded block-to-noise-biome lookup.
        var source = generator.d();
        var biomeManager = new dhn((x, y, z) -> source.getNoiseBiome(x, y, z, noise.b()), dhn.a(seed));
        for (int i = 1; i < args.length; i += 2) {
            var point = new ji(Integer.parseInt(args[i]), 64, Integer.parseInt(args[i + 1]));
            var biome = biomeManager.a(point).e().orElseThrow().a();
            System.out.printf("seed=%d sample=%s biome=%s%n", seed, point, biome);
        }
    }

}
