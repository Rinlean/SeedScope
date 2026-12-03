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
