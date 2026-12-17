# Nearby biome sampling probe

This probe compares Cubiomes' block-scale bulk output with individual block
samples at Y=64. A 128-block circle includes 51,433 sampled positions. The
probe generates the enclosing square with `genBiomes` and compares each
point in the circle with `getBiomeAt` for Java 1.21.1 and 1.21.4.

## Run on Windows

Run from the repository root in a Visual Studio Developer PowerShell with
the native build prerequisites.

```powershell
cargo build --release --locked
$library = Get-ChildItem target/release/build -Filter cubiomes_shim.lib -Recurse |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
cl /nologo /O2 /MD /Ioracle/cubiomes /Fotarget/nearby-biome.obj /Fetarget/nearby-biome.exe spikes/nearby-biome/coverage.c $library.FullName
./target/nearby-biome.exe
```

## Boundary fixtures

- Seed **257**, target **(4000, 3920)**, finds its nearest modeled plains
  at **(3999, 3836)**. The squared distance is **7057**, so radius 84
  rejects it and radius 85 includes it. The target samples swamp. Both
  official Java profiles independently returned swamp and plains at the
  respective Y=64 blocks.
- Seed **24469**, target **(0, 0)**, samples ocean and has no modeled
  swamp in the 128-block circle.

The samples agreed in all four cases. One Windows Ryzen 7 5700X check took
24–28 ms for the bulk square and 119–138 ms for individual circle samples.
An eventual search can run the nearby check after cheaper per-seed gates.
The circle still needs an exact inclusion test after square generation.
Larger radii increase sample count and cache size.

## Native loopback batches

On a Windows Ryzen 7 5700X, the release build scanned seeds 0–499 with one
worker for Java 1.21.4 double huts near the origin. The target and hut radii
were 10,000 and 128 blocks. The baseline had 135 matches. Requiring plains
within 128 blocks at Y=64 kept 43 matches. Directly sampling the circle for
each of the 135 baseline matches produced the same 43 ordered seeds and
coordinates.

Across three filtered runs of five 100-seed batches each, the loopback API
reported a median batch duration of 793 ms and a maximum of 969 ms. The
durations include both native search passes.

## Composed grids and the radius cap

Keep production scans at radius 128 or less. A single exact 2,048-block
square occupied one worker for over eight seconds in the native probe.
Even the circle generated the entire enclosing square before selecting
the included offsets. Step 4 and step 16 sampled single blocks directly,
so the sparse runs avoided the large square cache but could miss biomes.

### Native reproduction

Run the ignored library test in a fresh process per case. The probe
asserts that production validation accepts 128 and rejects 2,048, then
calls the internal sampler directly. See the [WASM run](wasm.md) for
the same inputs in a WASI test module.

```powershell
foreach ($env:RADIUS in 128,2048) {
    foreach ($env:SHAPE in "circle","square") {
        foreach ($env:STEP in 1,4,16) {
            cargo test --release --locked --lib -- --ignored --exact biome::grid::tests::benchmark_full_scan --nocapture
            if ($LASTEXITCODE) { throw "Benchmark failed" }
        }
    }
}
```

On 2026-12-17, the probe ran once per case on Windows 11 Pro 10.0.26300,
Ryzen 7 5700X, rustc 1.98.1, release profile, one worker, based on
`88e730c` with the composed grid evaluator. Each run applied Java 1.21.4
seed 257 before starting the clock, then visited every sample around
(4000, 3920) at Y=64 and summed the biome IDs. This forces a full scan
even when a normal rule could return early.

The stop column measures how far the first available stop boundary
overran a deadline 1 ms after the row started, with zero for a row
that finished early. The probe uses a one-row, one-seed batch. Actual
loopback jobs can process up to 100 such seeds per batch and observe
cancellation between batches, so UI stop times can be longer. Windows
peak working set includes the test process and oracle, measured with
`K32GetProcessMemoryInfo` immediately after each scan.

| Radius | Shape | Step | Samples | ID sum | Elapsed ms | Stop ms | Peak bytes |
|---:|---|---:|---:|---:|---:|---:|---:|
| 128 | Circle | 1 | 51433 | 307248 | 29.291 | 28.291 | 5681152 |
| 128 | Circle | 4 | 3209 | 19164 | 12.586 | 11.586 | 4853760 |
| 128 | Circle | 16 | 197 | 1179 | 0.955 | 0.000 | 4861952 |
| 128 | Square | 1 | 66049 | 386634 | 30.496 | 29.496 | 5193728 |
| 128 | Square | 4 | 4225 | 24680 | 17.045 | 16.045 | 4849664 |
| 128 | Square | 16 | 289 | 1682 | 1.090 | 0.090 | 4849664 |
| 2048 | Circle | 1 | 13176729 | 483475441 | 7373.607 | 7372.607 | 86200320 |
| 2048 | Circle | 4 | 823473 | 30212483 | 3175.850 | 3174.850 | 4861952 |
| 2048 | Circle | 16 | 51433 | 1885750 | 222.302 | 221.302 | 4878336 |
| 2048 | Square | 1 | 16785409 | 610907236 | 8203.063 | 8202.063 | 84692992 |
| 2048 | Square | 4 | 1050625 | 38219968 | 4223.017 | 4222.017 | 4870144 |
| 2048 | Square | 16 | 66049 | 2397687 | 271.321 | 270.321 | 4882432 |
